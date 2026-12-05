/** The unread count on the sidebar's Inbox item (11 "Badges"), capped at "99+". */
import { t } from "../../strings/index.js";
import { useUnread } from "./counts.js";

export function InboxCountBadge(props: { workspaceId: string }) {
  const unread = useUnread(props.workspaceId);
  if (unread <= 0) return null;
  return (
    <span
      data-slot="inbox-count"
      aria-label={t("inbox.unreadCount", { count: unread })}
      className="ml-auto rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground tabular-nums"
    >
      {unread > 99 ? t("inbox.count.cap") : unread}
    </span>
  );
}
