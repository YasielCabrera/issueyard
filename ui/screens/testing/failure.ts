import { act, fireEvent, screen } from "@testing-library/react";
import { expect, vi } from "vitest";
import { t } from "../../strings/index.js";

/** A raw error is nowhere on the page, and "Copy error details" copies it (12 §4.8). */
export async function expectOnlyCopied(...raw: string[]) {
  for (const text of raw) expect(document.body.textContent).not.toContain(text);
  const write = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockResolvedValue(undefined);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: t("failure.copy") }));
    await Promise.resolve();
  });
  for (const text of raw) expect(write.mock.calls[0][0]).toContain(text);
  write.mockRestore();
}
