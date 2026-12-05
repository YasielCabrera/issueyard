/** The inbox's global effects: count subscription, title, app badge and desktop notifications (11 "Badges", "Desktop notifications"). */
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useAccount, useAccountPreferences } from "../../lib/account.js";
import { useGo } from "../../lib/links.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import {
  POLL_MS,
  useInboxApi,
  type InboxApi,
  type InboxTotals,
  type NotificationType,
} from "./api.js";
import { recordCount, totalUnread, useKnownCounts } from "./counts.js";
import {
  DEFAULT_TYPES,
  deviceEnabled,
  isBurst,
  isLeader,
  joinElection,
  permission,
  remember,
  toShow,
} from "./desktop.js";
import { lineOf, type NameSource } from "./format.js";

export type Target = { id: string; name: string; slug: string };

export function InboxSignals() {
  const api = useInboxApi();
  const data = useOptionalWorkspace();
  const account = useAccount();
  const { preferences } = useAccountPreferences();
  const go = useGo();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const memberships = account.status === "ready" ? account.memberships : [];
  const targets: Target[] = memberships.map((m) => ({
    id: m.workspaceId,
    name: m.name,
    slug: m.slug,
  }));
  const current = data?.workspace.header.id;
  if (current && data && !targets.some((x) => x.id === current))
    targets.push({
      id: current,
      name: data.workspace.state.global.name,
      slug: data.slug,
    });
  return (
    <InboxEffects
      api={api}
      targets={targets}
      current={current}
      preferences={preferences}
      path={path}
      go={go}
      source={
        data
          ? {
              members: data.workspace.state.global.members,
              projects: data.projects,
            }
          : undefined
      }
    />
  );
}

/** The effects themselves, over the values the hooks gathered. */
export function InboxEffects(props: {
  api: InboxApi | undefined;
  targets: Target[];
  current: string | undefined;
  preferences: Record<string, unknown>;
  path: string;
  go: (href: string) => void;
  source: NameSource | undefined;
}) {
  const { api, targets, current, preferences, path, go } = props;
  const counts = useKnownCounts();
  const ids = targets.map((x) => x.id);
  const live = useRef({ targets, preferences, path, source: props.source, go });
  live.current = { targets, preferences, path, source: props.source, go };

  useEffect(() => joinElection(), []);

  useEffect(() => {
    if (!api) return;
    const handle = (workspaceId: string, totals: InboxTotals) => {
      recordCount(workspaceId, totals);
      void notify(api, workspaceId, live.current);
    };
    const stops = ids.map((id) =>
      id === current
        ? api.watch(id, (totals) => handle(id, totals))
        : undefined,
    );
    const poll = () => {
      for (const id of ids)
        if (id !== current)
          api.count(id).then(
            (totals) => handle(id, totals),
            () => undefined,
          );
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      clearInterval(timer);
      for (const stop of stops) stop?.();
    };
    // `ids` is rebuilt every render; its content is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, current, ids.join(",")]);

  const total = totalUnread(ids);
  const unread = (current ? counts[current]?.unread : total) ?? 0;
  useEffect(() => {
    document.title =
      unread > 0 ? `(${unread}) ${t("app.name")}` : t("app.name");
  }, [unread]);
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (!("setAppBadge" in nav)) return;
    const done = total > 0 ? nav.setAppBadge(total) : nav.clearAppBadge?.();
    done?.catch(() => undefined);
  }, [total, counts]);
  return null;
}

type Live = {
  targets: Target[];
  preferences: Record<string, unknown>;
  path: string;
  source: NameSource | undefined;
  go: (href: string) => void;
};

/** Shows the desktop notifications a change of `workspaceId` calls for (11 "When"). */
async function notify(api: InboxApi, workspaceId: string, live: Live) {
  if (!deviceEnabled() || permission() !== "granted" || !isLeader()) return;
  const target = live.targets.find((x) => x.id === workspaceId);
  if (!target) return;
  if (document.hasFocus() && live.path === `/${target.slug}/inbox`) return;
  try {
    const page = await api.inbox({
      workspaceId,
      filter: { includeRead: false, includeSnoozed: false },
      first: 20,
    });
    const chosen =
      (live.preferences["notifications.desktop.types"] as
        | NotificationType[]
        | undefined) ?? DEFAULT_TYPES;
    const { show, newest } = toShow(workspaceId, page.rows, chosen, new Date());
    remember(workspaceId, newest);
    if (show.length === 0) return;
    const open = (href: string, n: Notification) => {
      n.onclick = () => {
        window.focus();
        live.go(href);
        n.close();
      };
    };
    if (isBurst(show)) {
      const n = new Notification(
        t("inbox.desktop.burst", {
          count: show.length,
          workspace: target.name,
        }),
      );
      open(`/${target.slug}/inbox`, n);
      return;
    }
    for (const item of show) {
      const title =
        [item.ticketKey, item.ticketTitle].filter(Boolean).join(" · ") ||
        target.name;
      const excerpt = ["COMMENTED", "MENTIONED"].includes(item.type)
        ? item.excerpt?.slice(0, 100)
        : null;
      const line = lineOf({ ...item, excerpt: null }, live.source);
      const n = new Notification(title, {
        body: excerpt ? `${line}: ${excerpt}` : line,
        tag: item.id,
      });
      open(`/${target.slug}/inbox?item=${encodeURIComponent(item.id)}`, n);
    }
  } catch {
    // The next change tries again.
  }
}
