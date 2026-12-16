// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "../strings/index.js";
import { failureToast, failureToasts } from "./failure-toast.js";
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

it("announces what failed, and only copies the raw error", async () => {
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

  await userEvent.click(
    screen.getByRole("button", { name: t("failure.copy") }),
  );
  expect(writeText.mock.calls[0][0]).toMatch(
    /^Error: ENOSPC: .*\nVersion: Issueyard \d/,
  );
  expect(document.body.textContent).not.toContain("ENOSPC");
});

it("has nothing to copy when the sentence says it all", () => {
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

it("makes one toast for issues that fail alike", async () => {
  render(<Toaster />);
  failureToasts(
    [
      { key: "IY-1", error: new Error("select 1") },
      { key: "IY-2", error: new Error("select 1") },
      { key: "IY-3", error: new Error("That status is gone.") },
    ],
    (alike) => `${alike.map((f) => f.key).join(", ")} didn't move`,
  );
  expect(await screen.findByText("IY-1, IY-2 didn't move")).toBeTruthy();
  expect(await screen.findByText("IY-3 didn't move")).toBeTruthy();
  expect(screen.getByText("That status is gone.")).toBeTruthy();
  expect(document.body.textContent).not.toContain("select 1");
});
