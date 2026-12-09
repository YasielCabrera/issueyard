/**
 * 06 "Live refresh": the first change runs `run` at once, and the changes
 * that arrive in the next `ms` run it once more when that window ends. A
 * single change waits for nothing, a burst costs two runs, and a steady
 * stream still runs once per window.
 */
export function coalesce(run: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  const close = () => {
    if (pending) {
      pending = false;
      run();
      timer = setTimeout(close, ms);
    } else timer = undefined;
  };
  return {
    change() {
      if (timer) {
        pending = true;
        return;
      }
      run();
      timer = setTimeout(close, ms);
    },
    stop() {
      clearTimeout(timer);
      timer = undefined;
      pending = false;
    },
  };
}
