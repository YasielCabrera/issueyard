// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import { renderInRouter } from "../testing/render.js";
import { HealthBadge, healthSentence } from "./health-badge.js";
import { initiativeRow, progress } from "./testing/fake-initiatives-api.js";

afterEach(cleanup);

const badge = async (patch: Parameters<typeof initiativeRow>[0]) => {
  renderInRouter(<HealthBadge row={initiativeRow(patch)} />);
  await waitFor(() =>
    expect(document.querySelector("[data-health]")).not.toBeNull(),
  );
  return document.querySelector<HTMLElement>("[data-health]")!;
};

describe("the health badge", () => {
  // AC 12-17
  it.each([
    ["ON_TRACK", "bg-health-on-track"],
    ["AT_RISK", "bg-health-at-risk"],
    ["OFF_TRACK", "bg-health-off-track"],
  ] as const)(
    "draws a %s initiative as a %s dot with its label in foreground",
    async (health, token) => {
      const element = await badge({
        id: "a",
        health,
        noHealth: null,
        elapsed: 0.5,
      });
      const dot = element.querySelector("[data-health-dot]")!;
      expect(dot.className).toContain(token);
      expect(dot.className).toContain("size-2");
      expect(element.textContent).toBe(t(`initiatives.health.${health}`));
      expect(element.className).toContain("text-foreground");
      expect(element.className).not.toMatch(/text-health/);
    },
  );

  // AC 12-17
  it("draws No health as a muted ring and text, with the reason for a screen reader", async () => {
    const element = await badge({
      id: "a",
      health: null,
      noHealth: "NO_OPEN_WORK",
    });
    const dot = element.querySelector("[data-health-dot]")!;
    expect(dot.className).toContain("border-muted-foreground");
    expect(dot.className).not.toMatch(/bg-health/);
    expect(element.className).toContain("text-muted-foreground");
    expect(element.textContent).toContain(t("initiatives.health.none"));
    expect(element.textContent).toContain(t("initiatives.health.NO_OPEN_WORK"));
  });

  it("opens a popover with the inputs of the health result", async () => {
    const row = initiativeRow({
      id: "a",
      health: "AT_RISK",
      noHealth: null,
      elapsed: 0.7,
      progress: progress({ total: 100, completed: 62 }),
    });
    renderInRouter(<HealthBadge row={row} />);
    fireEvent.click(await screen.findByRole("button"));
    expect(await screen.findByText(healthSentence(row))).toBeTruthy();
    expect(healthSentence(row)).toBe(
      "62% done · 70% of time elapsed · 8 points behind",
    );
  });

  it("phrases a lead and an even pace", () => {
    const row = (done: number, elapsed: number) =>
      initiativeRow({
        id: "a",
        health: "ON_TRACK",
        noHealth: null,
        elapsed,
        progress: progress({ total: 100, completed: done }),
      });
    expect(healthSentence(row(80, 0.7))).toContain("10 points ahead");
    expect(healthSentence(row(70, 0.7))).toContain("on pace");
    expect(healthSentence(row(71, 0.7))).toContain("1 point ahead");
  });
});
