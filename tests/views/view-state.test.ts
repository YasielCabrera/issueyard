import {
  addCondition,
  removeCondition,
} from "../../ui/screens/views/model/filters.js";
import {
  changeOverlay,
  changedUnderOverlay,
  effectiveView,
  fixedBase,
  normalizeOverlay,
} from "../../ui/screens/views/model/view-state.js";

describe("a saved view's local overlay", () => {
  const saved = fixedBase("board");
  const base = {
    ...saved,
    filters: addCondition(saved.filters, "priority", ["HIGH"]),
  };

  // AC 06-30
  it("replaces the saved set when a condition is removed, and drops the dot when it's restored by hand", () => {
    const id = base.filters.conditions[0]!.id;
    const overlay = changeOverlay(base, undefined, {
      filters: removeCondition(base.filters, id),
    });
    const edited = effectiveView(base, overlay);
    expect(edited.dirty).toBe(true);
    expect(edited.filters.conditions).toEqual([]);
    const restored = addCondition(edited.filters, "priority", ["HIGH"]);
    expect(
      normalizeOverlay(base, { ...overlay, filters: restored }),
    ).toBeUndefined();
  });

  it("notices a save by someone else while the overlay is open", () => {
    const overlay = changeOverlay(base, undefined, { layout: "table" });
    expect(changedUnderOverlay(base, overlay)).toBe(false);
    const savedElsewhere = {
      ...base,
      display: { ...base.display, showArchived: true },
    };
    expect(changedUnderOverlay(savedElsewhere, overlay)).toBe(true);
  });
});
