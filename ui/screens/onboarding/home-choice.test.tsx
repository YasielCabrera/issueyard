// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import {
  HomeChoice,
  homeSelectionReady,
  type HomeSelection,
} from "./home-choice.js";

afterEach(cleanup);

function Page(props: { hasLocal: boolean; seen?: HomeSelection[] }) {
  const [value, setValue] = useState<HomeSelection>(
    props.hasLocal ? { kind: "device" } : { kind: "home", url: "" },
  );
  props.seen?.push(value);
  return (
    <HomeChoice hasLocal={props.hasLocal} value={value} onChange={setValue} />
  );
}

const urlField = () =>
  screen.getByLabelText(t("onboarding.home.url")) as HTMLInputElement;

describe("where the account lives", () => {
  // AC 12-12
  it("offers Connect to a home Switchboard with an empty URL field", async () => {
    render(<Page hasLocal />);
    const tile = screen.getByRole("radio", {
      name: t("onboarding.home.title"),
    });
    expect(
      screen.getByRole("radio", { name: t("onboarding.where.thisDevice") }),
    ).toHaveProperty("checked", true);
    expect(screen.queryByLabelText(t("onboarding.home.url"))).toBeNull();
    await userEvent.click(tile);
    expect(urlField().value).toBe("");
    expect(screen.getByText(t("onboarding.home.body"))).toBeTruthy();
  });

  // AC 12-12
  it("shows only the home tile, empty, where this Connect has no Switchboard of its own", () => {
    render(<Page hasLocal={false} />);
    expect(
      screen.queryByRole("radio", { name: t("onboarding.where.thisDevice") }),
    ).toBeNull();
    expect(urlField().value).toBe("");
  });

  // AC 12-12
  it("ships no home URL in the build's config or the desktop host", () => {
    const config = JSON.parse(
      readFileSync("powerhouse.config.json", "utf8"),
    ) as { connect: { drives: { defaultDrives: unknown[] } } };
    expect(config.connect.drives.defaultDrives).toEqual([]);
    const desktop = readFileSync("hosts/desktop/host.js", "utf8");
    expect(desktop).not.toMatch(/TICKET_LANDIA_HOME_URL|home\.json/);
    expect(readFileSync("ui/lib/home-store.ts", "utf8")).not.toMatch(
      /https?:\/\/(?!127\.0\.0\.1)/,
    );
  });

  it("accepts a home only when it is https or on this computer", async () => {
    const seen: HomeSelection[] = [];
    render(<Page hasLocal={false} seen={seen} />);
    await userEvent.type(urlField(), "http://home.example.com");
    expect(screen.getByRole("alert").textContent).toBe(
      t("onboarding.home.invalid"),
    );
    expect(homeSelectionReady(seen.at(-1)!)).toBe(false);
    await userEvent.clear(urlField());
    await userEvent.type(urlField(), "https://home.example.com");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(homeSelectionReady(seen.at(-1)!)).toBe(true);
    expect(homeSelectionReady({ kind: "device" })).toBe(true);
    expect(
      homeSelectionReady({ kind: "home", url: "http://127.0.0.1:7879" }),
    ).toBe(true);
  });
});
