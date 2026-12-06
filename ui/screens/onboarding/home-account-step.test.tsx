// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseHome } from "../../lib/home-store.js";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { renderInRouter } from "../testing/render.js";
import { HomeAccountStep } from "./home-account-step.js";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const LOCAL = "http://127.0.0.1:7879";
const HOME = "https://home.example.com";

function render(home: FakeIndexApi, attach = vi.fn(() => Promise.resolve())) {
  const origins: string[] = [];
  renderInRouter(
    <HomeAccountStep
      fallback={LOCAL}
      apiFor={(origin) => {
        origins.push(origin);
        return home;
      }}
      attach={attach}
    />,
    "/onboarding",
  );
  return { origins, attach };
}

describe("the account on the home the user chose", () => {
  it("creates the account on the typed home, after checking its version", async () => {
    chooseHome(HOME);
    const home = new FakeIndexApi();
    const { origins, attach } = render(home);
    expect(
      await screen.findByRole("heading", {
        name: t("onboarding.workspace.title"),
      }),
    ).toBeTruthy();
    expect(origins).toEqual([HOME]);
    expect(home.calls.map((c) => c.method)).toEqual([
      "serverInfo",
      "account",
      "createAccount",
    ]);
    expect(attach).toHaveBeenCalledWith(HOME, "home-drive");
  });

  it("refuses a home that needs a newer build", async () => {
    chooseHome(HOME);
    const home = new FakeIndexApi();
    home.minimumClientVersion = "9.0.0";
    render(home);
    expect(
      await screen.findByText(t("onboarding.home.tooOld.title")),
    ).toBeTruthy();
    expect(home.calls.map((c) => c.method)).toEqual(["serverInfo"]);
  });

  it("tells the user to ask the operator when the home doesn't accept the address", async () => {
    chooseHome(HOME);
    const home = new FakeIndexApi();
    home.failNext("createAccount", "ACCOUNT_NOT_ALLOWED");
    render(home);
    expect(
      await screen.findByText(t("onboarding.home.notAllowed.body")),
    ).toBeTruthy();
  });

  it("offers Retry when the home can't be reached", async () => {
    chooseHome(HOME);
    const home = new FakeIndexApi();
    home.failNext("serverInfo", "NETWORK");
    home.serverInfo = () => Promise.reject(new Error("offline"));
    render(home);
    expect(
      await screen.findByRole("button", { name: t("onboarding.retry") }),
    ).toBeTruthy();
  });
});
