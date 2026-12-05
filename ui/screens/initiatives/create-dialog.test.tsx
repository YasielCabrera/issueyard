// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPS, TL, workspace } from "../../../tests/views/fixture.js";
import { t } from "../../strings/index.js";
import { CreateInitiativeDialog } from "./create-dialog.js";
import type { NewInitiative } from "./documents.js";

afterEach(cleanup);

function open(
  onCreate: (input: NewInitiative) => Promise<void> = () => Promise.resolve(),
) {
  const onOpenChange = vi.fn();
  render(
    <CreateInitiativeDialog
      open
      onOpenChange={onOpenChange}
      members={workspace.members}
      projects={[TL, OPS]}
      defaultProjectIds={[TL.id]}
      onCreate={onCreate}
    />,
  );
  return { onOpenChange };
}

const submit = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: t("initiatives.create.submit"),
  });

describe("the New initiative dialog", () => {
  it("needs a title and creates with what was entered", async () => {
    const onCreate = vi.fn(() => Promise.resolve());
    open(onCreate);
    expect(submit().disabled).toBe(true);
    await userEvent.type(
      screen.getByLabelText(t("initiatives.create.name")),
      "  Launch  ",
    );
    expect(submit().disabled).toBe(false);
    fireEvent.change(screen.getByLabelText(t("initiatives.create.status")), {
      target: { value: "ACTIVE" },
    });
    fireEvent.change(screen.getByLabelText(t("initiatives.create.priority")), {
      target: { value: "HIGH" },
    });
    fireEvent.change(screen.getByLabelText(t("initiatives.create.owner")), {
      target: { value: workspace.members[1].address },
    });
    fireEvent.change(screen.getByLabelText(t("initiatives.create.target")), {
      target: { value: "2026-12-31" },
    });
    await userEvent.click(screen.getByRole("checkbox", { name: OPS.name }));
    await userEvent.click(submit());
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate).toHaveBeenCalledWith({
      title: "Launch",
      description: "",
      status: "ACTIVE",
      priority: "HIGH",
      ownerAddress: workspace.members[1].address,
      startDate: null,
      targetDate: "2026-12-31",
      projectIds: [TL.id, OPS.id],
    });
  });

  it("refuses a target before the start", async () => {
    open();
    await userEvent.type(
      screen.getByLabelText(t("initiatives.create.name")),
      "Goal",
    );
    fireEvent.change(screen.getByLabelText(t("initiatives.create.start")), {
      target: { value: "2026-12-10" },
    });
    fireEvent.change(screen.getByLabelText(t("initiatives.create.target")), {
      target: { value: "2026-12-09" },
    });
    expect(screen.getByRole("alert").textContent).toBe(
      t("initiatives.create.dateRange"),
    );
    expect(submit().disabled).toBe(true);
  });

  it("says so when the creation fails and lets the person retry", async () => {
    const onCreate = vi
      .fn<(input: NewInitiative) => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce();
    open(onCreate);
    await userEvent.type(
      screen.getByLabelText(t("initiatives.create.name")),
      "Goal",
    );
    await userEvent.click(submit());
    expect((await screen.findByRole("alert")).textContent).toBe(
      t("initiatives.create.failed"),
    );
    await userEvent.click(submit());
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
  });
});
