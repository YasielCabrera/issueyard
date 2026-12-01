import { Skeleton } from "../components/ui/skeleton.js";
import { t } from "../strings/index.js";

/** The content area while a page loads, and on the prerendered loading
 * screen (12 §4.5): the content only, never a second shell. */
export function ContentSkeleton() {
  return (
    <div
      role="status"
      aria-label={t("loading.label")}
      className="flex flex-col gap-3 p-6"
    >
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-full max-w-xl" />
      <Skeleton className="h-4 w-full max-w-md" />
    </div>
  );
}
