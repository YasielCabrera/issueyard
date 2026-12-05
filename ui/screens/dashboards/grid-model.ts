// The grid of 11 "Edit layout", as pure functions: 12 columns, rows of 40 px,
// 24 px between columns and 16 px between rows, vertical compaction.
export const COLUMNS = 12;
export const ROW_HEIGHT = 40;
export const GAP_X = 24;
export const GAP_Y = 16;
export const MIN_WIDTH = 2;
export const MIN_HEIGHT = 2;
export const NARROW_BELOW = 768;

export type Box = { id: string; x: number; y: number; w: number; h: number };

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const reading = (a: Box, b: Box) => a.y - b.y || a.x - b.x;

/**
 * Pulls every box up until it rests on another or on the top edge. Boxes in
 * `pinned` stay where they are and the others settle around them.
 */
export function compact<T extends Box>(
  boxes: readonly T[],
  pinned: ReadonlySet<string> = new Set(),
): T[] {
  const placed: T[] = boxes.filter((box) => pinned.has(box.id));
  const settled = new Map<string, T>(placed.map((box) => [box.id, box]));
  for (const box of [...boxes]
    .filter((candidate) => !pinned.has(candidate.id))
    .sort(reading)) {
    let y = box.y;
    while (
      y > 0 &&
      !placed.some((other) => overlaps({ ...box, y: y - 1 }, other))
    )
      y -= 1;
    const next = { ...box, y };
    placed.push(next);
    settled.set(box.id, next);
  }
  return boxes.map((box) => settled.get(box.id)!);
}

/** Pushes the boxes that `moved` overlaps down, in reading order, then compacts around it. */
function settle<T extends Box>(boxes: readonly T[], movedId: string): T[] {
  const moved = boxes.find((box) => box.id === movedId)!;
  const placed: T[] = [moved];
  const result = new Map<string, T>([[movedId, moved]]);
  for (const box of [...boxes]
    .filter((candidate) => candidate.id !== movedId)
    .sort(reading)) {
    let next = box;
    while (placed.some((other) => overlaps(next, other)))
      next = { ...next, y: next.y + 1 };
    placed.push(next);
    result.set(box.id, next);
  }
  return compact(
    boxes.map((box) => result.get(box.id)!),
    new Set([movedId]),
  );
}

/** Moves a box to the cell `x, y`, keeping it inside the columns and pushing others down. */
export function moveTo<T extends Box>(
  boxes: readonly T[],
  id: string,
  x: number,
  y: number,
): T[] {
  return settle(
    boxes.map((box) =>
      box.id === id
        ? {
            ...box,
            x: Math.min(Math.max(0, x), COLUMNS - box.w),
            y: Math.max(0, y),
          }
        : box,
    ),
    id,
  );
}

/** Puts a new box at the cell `x, y`, inside the columns, pushing the others down. */
export function insertAt<T extends Box>(
  boxes: readonly T[],
  box: T,
  x: number,
  y: number,
): T[] {
  return settle(
    [
      ...boxes,
      {
        ...box,
        x: Math.min(Math.max(0, x), COLUMNS - box.w),
        y: Math.max(0, y),
      },
    ],
    box.id,
  );
}

/** The cell under a point of a grid whose box is `rect`. */
export function cellAt(
  rect: { left: number; top: number; width: number },
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const columnPitch = (rect.width + GAP_X) / COLUMNS;
  return {
    x: Math.floor((clientX - rect.left) / columnPitch),
    y: Math.floor((clientY - rect.top) / (ROW_HEIGHT + GAP_Y)),
  };
}

/** Gives a box a new size, at least `minHeight` rows tall and `MIN_WIDTH` wide. */
export function resizeTo<T extends Box>(
  boxes: readonly T[],
  id: string,
  w: number,
  h: number,
  minHeight = MIN_HEIGHT,
): T[] {
  return settle(
    boxes.map((box) =>
      box.id === id
        ? {
            ...box,
            w: Math.min(Math.max(MIN_WIDTH, w), COLUMNS - box.x),
            h: Math.max(minHeight, h),
          }
        : box,
    ),
    id,
  );
}

/** The first free spot at the bottom for a box of `w` by `h`. */
export function spotAtBottom(boxes: readonly Box[]): { x: number; y: number } {
  return {
    x: 0,
    y: boxes.reduce((bottom, box) => Math.max(bottom, box.y + box.h), 0),
  };
}

/** Two columns for a narrow screen: a box of up to 3 columns takes one, the rest take both. */
export function narrowLayout<T extends Box>(boxes: readonly T[]): T[] {
  const columns = [0, 0];
  const placed = new Map<string, T>();
  for (const box of [...boxes].sort(reading)) {
    const single = box.w <= 3;
    const column = single ? (columns[0] <= columns[1] ? 0 : 1) : 0;
    const y = single ? columns[column] : Math.max(columns[0], columns[1]);
    placed.set(box.id, {
      ...box,
      x: single ? column : 0,
      y,
      w: single ? 1 : 2,
    });
    if (single) columns[column] = y + box.h;
    else columns[0] = columns[1] = y + box.h;
  }
  return boxes.map((box) => placed.get(box.id)!);
}
