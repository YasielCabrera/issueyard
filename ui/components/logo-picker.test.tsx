// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LogoError } from "../lib/logo-image.js";
import { t } from "../strings/index.js";
import { LogoPicker } from "./logo-picker.js";
import { Tile } from "./tile.js";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.mocked(toast.error).mockClear();
});

const LOGO = "data:image/png;base64,iVBORw0KGgo=";
const png = () => new File(["png"], "logo.png", { type: "image/png" });

describe("a tile", () => {
  it("draws a logo icon as an image and other icons as text", () => {
    const { container, rerender } = render(
      <Tile icon={LOGO} color={null} fallback="P" className="bg-primary" />,
    );
    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe(LOGO);
    expect(container.firstElementChild?.className).toContain("bg-transparent");
    expect(container.firstElementChild?.className).not.toContain("bg-primary");

    rerender(<Tile icon="🚀" color={null} fallback="P" />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("🚀");

    rerender(<Tile icon={null} color="#000000" fallback="P" />);
    expect(container.textContent).toBe("P");
  });

  it("never draws a data URL that isn't a raster image", () => {
    const { container } = render(
      <Tile
        icon="data:image/svg+xml;base64,PHN2Zz4="
        color={null}
        fallback="P"
      />,
    );
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("the logo picker", () => {
  it("hands the converted upload to onChange", async () => {
    const onChange = vi.fn();
    const convert = vi.fn(() => Promise.resolve(LOGO));
    render(
      <LogoPicker hasLogo={false} onChange={onChange} convert={convert} />,
    );
    const file = png();
    await userEvent.upload(screen.getByTestId("logo-file"), file);
    expect(convert).toHaveBeenCalledWith(file);
    expect(onChange).toHaveBeenCalledWith(LOGO);
    expect(screen.queryByRole("button", { name: t("logo.remove") })).toBeNull();
  });

  it("removes a logo with null", async () => {
    const onChange = vi.fn();
    render(<LogoPicker hasLogo onChange={onChange} />);
    expect(
      screen.getByRole("button", { name: t("logo.change") }),
    ).toBeDefined();
    await userEvent.click(
      screen.getByRole("button", { name: t("logo.remove") }),
    );
    expect(onChange).toHaveBeenCalledWith(null);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: t("logo.change") }),
    );
  });

  it("says why a file can't be a logo and changes nothing", async () => {
    const onChange = vi.fn();
    render(
      <LogoPicker
        hasLogo={false}
        onChange={onChange}
        convert={() => Promise.reject(new LogoError("unreadable"))}
      />,
    );
    await userEvent.upload(screen.getByTestId("logo-file"), png());
    expect(toast.error).toHaveBeenCalledWith(
      t("logo.unreadable", { name: "logo.png" }),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is disabled for someone who can't edit", () => {
    render(<LogoPicker hasLogo disabled onChange={vi.fn()} />);
    for (const name of [t("logo.change"), t("logo.remove")])
      expect(screen.getByRole("button", { name })).toHaveProperty(
        "disabled",
        true,
      );
  });
});
