/** A dot on a workspace row of the switcher when that workspace has unread items (11 "Badges"). */
import { t } from "../../strings/index.js";
import { useUnread } from "./counts.js";

export function UnreadMark(props: { workspaceId: string }) {
  if (useUnread(props.workspaceId) <= 0) return null;
  return (
    <span
      data-slot="unread-mark"
      role="img"
      aria-label={t("inbox.unreadMark")}
      className="size-2 rounded-full bg-primary"
    />
  );
}
