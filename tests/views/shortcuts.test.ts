// @vitest-environment happy-dom
import { isSingleKeyTarget, onShortcut } from "../../ui/shell/shortcuts.js";

function press(init: KeyboardEventInit, target: EventTarget = document.body) {
  const event = new KeyboardEvent("keydown", {
    ...init,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe("shortcuts", () => {
  it("never fires a single key while typing in a field, and fires outside one", () => {
    const seen: string[] = [];
    const stop = onShortcut((event) => {
      if (!isSingleKeyTarget(event.target) || event.metaKey || event.ctrlKey)
        return false;
      seen.push(event.key);
      return true;
    });
    const input = document.createElement("input");
    document.body.append(input);
    press({ key: "f" }, input);
    const outside = press({ key: "f" });
    stop();
    input.remove();
    expect(seen).toEqual(["f"]);
    expect(outside.defaultPrevented).toBe(true);
  });

  it("leaves ⌘N, ⌘T and ⌘W to the browser", () => {
    const stop = onShortcut(() => false);
    const events = ["n", "t", "w"].map((key) => press({ key, metaKey: true }));
    stop();
    expect(events.map((e) => e.defaultPrevented)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("holds single keys while a menu or dialog is open", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.dataset.state = "open";
    document.body.append(dialog);
    expect(isSingleKeyTarget(document.body)).toBe(false);
    dialog.remove();
    expect(isSingleKeyTarget(document.body)).toBe(true);
  });
});
