// Browser-side timing for the budgets of 06: every number comes from the
// page's own clock, never from time around a Playwright call.
//
// - Start: the `timeStamp` of the input event that starts the scenario (the
//   click, the last keystroke, the pointer release), from a capture listener.
// - End: the frame that first paints the expected DOM. A rAF loop checks the
//   condition at the start of each frame; once it holds, that frame renders
//   it, and a message posted from the rAF callback runs after the frame's
//   rendering task, so its `performance.now()` includes style, layout and
//   paint of that frame.
import type { Page } from "@playwright/test";

/** What the screen shows once the scenario is done. */
export type Shown = {
  /** Elements that must exist; with `text`, one whose text contains it. */
  selector: string;
  text?: string;
  /** An `input` or `textarea` under `selector` with this value. */
  value?: string;
  /** Exactly this many elements match `selector`, before `text` and `value` narrow them. */
  count?: number;
};

export type Painted = {
  /** From the start event to the frame that painted `shown`. */
  ms: number;
  /** `performance.timeOrigin` + the paint, comparable across pages. */
  paintedAt: number;
  startedAt: number;
  /** Requests the page started in the window, in ms from the start event. */
  fetches: { what: string | undefined; from: number; to: number }[];
};

type ArmSpec = {
  trigger: "click" | "keydown" | "pointerup";
  shown: Shown;
  /** With `keydown`: the input's value when the screen is done, proving no earlier query answered. */
  finalValue?: string;
  timeoutMs: number;
};

/** Arms the probe in `page`; `paint` resolves once the screen shows `shown`. */
export async function armPaint(
  page: Page,
  spec: Omit<ArmSpec, "timeoutMs"> & { timeoutMs?: number },
): Promise<{ painted: () => Promise<Painted> }> {
  await page.evaluate(
    (spec: ArmSpec) => {
      const holds = (): boolean => {
        let found = [...document.querySelectorAll(spec.shown.selector)];
        if (spec.shown.count !== undefined && found.length !== spec.shown.count)
          return false;
        if (spec.shown.text !== undefined)
          found = found.filter((el) =>
            el.textContent.includes(spec.shown.text!),
          );
        if (spec.shown.value !== undefined)
          found = found.filter((el) =>
            [...el.querySelectorAll("input, textarea")].some(
              (field) => (field as HTMLInputElement).value === spec.shown.value,
            ),
          );
        return found.length > 0;
      };
      // The default buffer of 250 entries fills in a long session.
      performance.setResourceTimingBufferSize(100_000);
      const w = window as unknown as { __perfPaint: Promise<unknown> };
      w.__perfPaint = new Promise((resolve) => {
        let start: number | null = null;
        const onEvent = (event: Event) => {
          // Each keystroke restarts the clock: the budget runs from the last.
          if (start === null || spec.trigger === "keydown")
            start = event.timeStamp;
        };
        document.addEventListener(spec.trigger, onEvent, true);
        const finish = (result: unknown) => {
          document.removeEventListener(spec.trigger, onEvent, true);
          resolve(result);
        };
        const deadline = performance.now() + spec.timeoutMs;
        const frame = () => {
          if (start !== null && holds()) {
            const from = start;
            const active = document.activeElement as HTMLInputElement | null;
            const value = active?.value;
            const channel = new MessageChannel();
            channel.port1.onmessage = () => {
              const now = performance.now();
              if (spec.finalValue !== undefined && value !== spec.finalValue)
                finish({
                  error: `the screen was done while the input held "${value}"`,
                });
              else
                finish({
                  ms: now - from,
                  paintedAt: performance.timeOrigin + now,
                  startedAt: performance.timeOrigin + from,
                  fetches: performance
                    .getEntriesByType("resource")
                    .map((entry) => entry as PerformanceResourceTiming)
                    .filter((entry) => entry.startTime >= from)
                    .map((entry) => ({
                      what: entry.name.split("/").pop(),
                      from: Math.round(entry.startTime - from),
                      to: Math.round(entry.responseEnd - from),
                    })),
                });
            };
            channel.port2.postMessage(null);
            return;
          }
          if (performance.now() > deadline)
            return finish({
              error: start === null ? "no start event" : "never shown",
            });
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
    },
    { timeoutMs: 20_000, ...spec },
  );
  return {
    painted: async () => {
      const result = await page.evaluate(
        () =>
          (window as unknown as { __perfPaint: Promise<unknown> }).__perfPaint,
      );
      const r = result as Painted | { error: string };
      if ("error" in r) throw new Error(r.error);
      return r;
    },
  };
}

/** Waits in `page` until `shown` is painted, and returns that paint's time on the shared clock. */
export async function paintedAt(
  page: Page,
  shown: Shown,
  timeoutMs = 20_000,
): Promise<number> {
  const result = await page.evaluate(
    ({ shown, timeoutMs }) =>
      new Promise<number | null>((resolve) => {
        const deadline = performance.now() + timeoutMs;
        const frame = () => {
          let found = [...document.querySelectorAll(shown.selector)];
          if (shown.text !== undefined)
            found = found.filter((el) => el.textContent.includes(shown.text!));
          if (found.length > 0) {
            const channel = new MessageChannel();
            channel.port1.onmessage = () =>
              resolve(performance.timeOrigin + performance.now());
            channel.port2.postMessage(null);
            return;
          }
          if (performance.now() > deadline) return resolve(null);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    { shown, timeoutMs },
  );
  if (result === null) throw new Error(`${shown.selector} was never shown`);
  return result;
}

export type DropFrame = {
  /** Frames after the release until the card was in its new column: 1 is the frame right after. */
  frames: number;
  /** `performance.timeOrigin` + the release, comparable across pages. */
  releasedAt: number;
};

/** Arms a check of the frame after the next pointer release: is `card` inside `target`? */
export async function armDropFrame(
  page: Page,
  card: string,
  target: string,
): Promise<{ frame: () => Promise<DropFrame> }> {
  await page.evaluate(
    ({ card, target }) => {
      const w = window as unknown as { __perfDrop: Promise<unknown> };
      w.__perfDrop = new Promise((resolve) => {
        const onUp = (event: Event) => {
          document.removeEventListener("pointerup", onUp, true);
          const releasedAt = performance.timeOrigin + event.timeStamp;
          let frames = 0;
          const frame = () => {
            frames += 1;
            const there = !!document.querySelector(`${target} ${card}`);
            if (there || frames > 120)
              return resolve({
                frames,
                releasedAt,
              });
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        };
        document.addEventListener("pointerup", onUp, true);
      });
    },
    { card, target },
  );
  return {
    frame: async () =>
      (await page.evaluate(
        () =>
          (window as unknown as { __perfDrop: Promise<unknown> }).__perfDrop,
      )) as DropFrame,
  };
}

export type ScrollResult = {
  /** Frame durations over 32 ms, and the longest. */
  slowFrames: number;
  longestFrameMs: number;
  frames: number;
  /** The most card elements mounted in the column at once. */
  maxMounted: number;
  /** The last card index reached. */
  reached: number;
};

/**
 * Scrolls `column`'s card list to its end, `step` px per frame, loading
 * pages as the board does, and times every frame from rAF to rAF.
 */
export async function scrollColumn(
  page: Page,
  column: string,
  total: number,
  step: number,
): Promise<ScrollResult> {
  return page.evaluate(
    ({ column, total, step }) =>
      new Promise<ScrollResult>((resolve, reject) => {
        const section = document.querySelector(column);
        const list = section?.querySelector<HTMLElement>(".overflow-y-auto");
        if (!section || !list) return reject(new Error(`no ${column}`));
        const durations: number[] = [];
        let last: number | null = null;
        let maxMounted = 0;
        let reached = 0;
        let idle = 0;
        const frame = (now: number) => {
          if (last !== null) durations.push(now - last);
          last = now;
          maxMounted = Math.max(
            maxMounted,
            section.querySelectorAll("[data-testid=ticket-card]").length,
          );
          for (const card of section.querySelectorAll("[data-index]"))
            reached = Math.max(
              reached,
              Number(card.getAttribute("data-index")),
            );
          const before = list.scrollTop;
          list.scrollTop = before + step;
          // At the end of what's loaded, the board fetches the next page.
          idle = list.scrollTop === before ? idle + 1 : 0;
          if (reached >= total - 1 || idle > 600) {
            const slow = durations.filter((d) => d > 32);
            return resolve({
              slowFrames: slow.length,
              longestFrameMs: Math.max(...durations),
              frames: durations.length,
              maxMounted,
              reached,
            });
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    { column, total, step },
  );
}
