// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "../strings/index.js";
import { failureToast } from "./failure-toast.js";
import { Failure } from "./failure.js";
import { Toaster } from "./ui/sonner.js";

const writeText = vi.fn((_text: string) => Promise.resolve());
beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  toast.dismiss();
  writeText.mockClear();
});

const RAW = "ENOSPC: no space left on device, copyfile '/a/b' -> '/c/d'";

it("announces what failed, and keeps the raw error under Show details, to read and copy", async () => {
  render(
    <Failure
      title="The backup failed"
      text="Pick another folder."
      details={[
        ["Error", RAW],
        ["Folder", null],
      ]}
    />,
  );
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe("The backup failed Pick another folder.");
  expect(screen.queryByText(RAW)).toBeNull();

  const toggle = screen.getByRole("button", { name: t("common.showDetails") });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await userEvent.click(toggle);
  expect(screen.getByText(RAW)).toBeTruthy();
  expect(screen.queryByText("Folder")).toBeNull();
  // The error is not part of what is announced.
  expect(alert.textContent).not.toContain("ENOSPC");
  await userEvent.click(
    screen.getByRole("button", { name: t("failure.copy") }),
  );
  expect(writeText.mock.calls[0][0]).toMatch(
    /^Error: ENOSPC: .*\nVersion: Issueyard \d/,
  );

  await userEvent.click(
    screen.getByRole("button", { name: t("common.hideDetails") }),
  );
  expect(screen.queryByText(RAW)).toBeNull();
});

it("has no Show details when the sentence says it all", () => {
  render(<Failure title="GitHub can't be reached." size="row" role="status" />);
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("shows a known error's sentence in a toast, with nothing to copy", async () => {
  render(<Toaster />);
  failureToast("The layout wasn't saved", { code: "NETWORK", message: "x" });
  expect(await screen.findByText(t("error.network"))).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: t("failure.copyShort") }),
  ).toBeNull();
});

it("offers Copy error in the toast of an error with no sentence", async () => {
  render(<Toaster />);
  failureToast("The dashboard wasn't created", new Error("no parent folder"));
  expect(await screen.findByText("The dashboard wasn't created")).toBeTruthy();
  expect(screen.queryByText(/no parent folder/)).toBeNull();
  await userEvent.click(
    await screen.findByRole("button", { name: t("failure.copyShort") }),
  );
  expect(writeText.mock.calls[0][0]).toContain("Error: no parent folder\n");
});

it("scrolls the details into view when they open, not on later renders", async () => {
  const scrolled = vi
    .spyOn(Element.prototype, "scrollIntoView")
    .mockImplementation(() => undefined);
  const failure = (title: string) => (
    <Failure title={title} details={[["Error", RAW]]} />
  );
  const { rerender } = render(failure("The backup failed"));
  await userEvent.click(
    screen.getByRole("button", { name: t("common.showDetails") }),
  );
  rerender(failure("The backup failed again"));
  expect(scrolled).toHaveBeenCalledOnce();
  scrolled.mockRestore();
});
