// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OrganizationPicker } from "../../ui/embedded/organization-picker.js";
import { IndexApiError } from "../../ui/lib/index-api.js";
import { driveText } from "../../ui/strings/drive.js";

const { reviewOwner } = vi.hoisted(() => ({ reviewOwner: vi.fn() }));
vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<object>()),
  useUser: () => ({ address: "0xA11CE" }),
}));
vi.mock("../../ui/lib/organization-owner.js", async (original) => ({
  ...(await original<object>()),
  reviewOwner,
}));

afterEach(cleanup);

async function failWith(error: Error) {
  reviewOwner.mockRejectedValueOnce(error);
  render(
    <OrganizationPicker
      initial={{ origin: "https://owner.test" }}
      attach={() => Promise.resolve()}
      open={() => undefined}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Find workspaces" }));
  return (await screen.findByRole("alert")).textContent;
}

it("never shows a raw error, and offers it to copy", async () => {
  for (const error of [
    new SyntaxError("Unexpected token '<', \"<!doctype\" is not valid JSON"),
    new IndexApiError("HTTP_502", "upstream 10.0.0.4 refused"),
  ]) {
    const shown = await failWith(error);
    expect(shown).not.toContain(error.message);
    expect(shown).toContain(driveText("drive.setup.unavailable"));
    screen.getByRole("button", { name: "Copy error details" });
    cleanup();
  }
});

it("shows the setup's own sentences as they are", async () => {
  const text = driveText("drive.pairing.https");
  expect(await failWith(new Error(text))).toContain(text);
  expect(
    screen.queryByRole("button", { name: "Copy error details" }),
  ).toBeNull();
});
