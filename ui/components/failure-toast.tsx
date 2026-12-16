import { toast } from "sonner";
import { rawError, reasonOf } from "../lib/errors.js";
import { formatDateTime, t } from "../strings/index.js";
import { CopyButton } from "./copy-button.js";
import { failureReport } from "./failure.js";

/**
 * Says in a toast what failed and why. An error with no sentence of its own
 * stays until it is dismissed and offers "Copy error".
 */
export function failureToast(title: string, error: unknown) {
  const sentence = reasonOf(error);
  if (sentence) {
    toast.error(title, { description: sentence });
    return;
  }
  toast.error(title, {
    description: t("failure.tryAgain"),
    duration: Infinity,
    closeButton: true,
    action: (
      <CopyButton
        size="xs"
        className="ms-auto shrink-0"
        value={failureReport([
          [t("failure.error"), rawError(error)],
          [t("failure.time"), formatDateTime(new Date())],
        ])}
        label={t("failure.copyShort")}
      />
    ),
  });
}

/** One toast for each different error, so that many issues failing alike make one. */
export function failureToasts<T extends { error: unknown }>(
  failures: readonly T[],
  title: (alike: readonly T[]) => string,
) {
  const groups = new Map<string, T[]>();
  for (const failure of failures) {
    const key = rawError(failure.error);
    groups.set(key, [...(groups.get(key) ?? []), failure]);
  }
  for (const alike of groups.values())
    failureToast(title(alike), alike[0].error);
}
