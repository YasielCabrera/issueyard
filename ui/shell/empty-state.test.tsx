// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { SearchX } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptyState } from "./empty-state.js";

afterEach(cleanup);

describe("EmptyState", () => {
  it("shows a decorative spot instead of the icon when given art", () => {
    const { container } = render(
      <EmptyState
        art="done"
        title="You're all caught up"
        description="Nothing new."
        action={<button type="button">Refresh</button>}
      />,
    );
    const images = container.querySelectorAll("img");
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      expect(image.getAttribute("alt")).toBe("");
      expect(image.getAttribute("aria-hidden")).toBe("true");
    }
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("You're all caught up")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
  });

  it("keeps the icon without art", () => {
    const { container } = render(
      <EmptyState icon={SearchX} title="Nothing here" description="" />,
    );
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });
});
