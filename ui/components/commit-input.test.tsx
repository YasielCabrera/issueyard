// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, it, expect, vi } from "vitest";
import { CommitInput } from "./commit-input.js";
afterEach(cleanup);

it("sends an edit once when Enter and blur beat the owner acknowledgement and sends nothing on Escape", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  render(<CommitInput value="4" onCommit={save} />);
  const field = screen.getByRole("textbox");
  await user.type(field, "3{Enter}");
  await user.tab();
  expect(save).toHaveBeenCalledExactlyOnceWith("43");
  await user.type(field, "2{Escape}");
  expect(save).toHaveBeenCalledTimes(1);
  expect((field as HTMLInputElement).value).toBe("4");
  await user.type(field, "5");
  await user.tab();
  expect(save).toHaveBeenLastCalledWith("45");
});
