import { toast } from "sonner";
import { errorCodeOf, knownSentence, rawError } from "../lib/errors.js";
import { formatDateTime, t } from "../strings/index.js";
import { CopyButton } from "./copy-button.js";
import { failureReport } from "./failure.js";

/**
 * Says in a toast what failed and why. A toast has no room for details, so
 * an error with no sentence stays until it is dismissed and offers "Copy
 * error".
 */
export function failureToast(title: string, error: unknown) {
  const sentence = knownSentence(errorCodeOf(error as Error));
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
