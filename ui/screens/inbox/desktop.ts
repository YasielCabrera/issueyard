// Desktop notifications (11 "Desktop notifications"): the Web Notification
// API in a browser, the shell's native notifications in the desktop app.
// Nothing here asks for permission: that happens only from the settings
// switch or the banner's Turn on.
import type { InboxItem, NotificationType } from "./api.js";

/** On by default: the types that need a person (11). */
export const DEFAULT_TYPES: readonly NotificationType[] = [
  "ASSIGNED",
  "MENTIONED",
  "PLAN_READY",
  "PLAN_COMMENTED",
  "GITHUB_CONFLICT",
  "SYNC_ERROR",
  "FORGED_OPERATION",
  "SYNC_STUCK",
  "EDIT_NOT_APPLIED",
];

export const RECENT_MS = 5 * 60 * 1000;
export const BURST = { count: 3, windowMs: 10_000 };

const DEVICE_KEY = "issueyard.desktop-notifications";
const SHOWN_KEY = "issueyard.desktop-shown";

const store = (): Storage | undefined => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};

/** The device switch: permission is per device, so the switch is too. */
export const deviceEnabled = () => store()?.getItem(DEVICE_KEY) === "on";
export function setDeviceEnabled(on: boolean) {
  try {
    store()?.setItem(DEVICE_KEY, on ? "on" : "off");
  } catch {
    // The switch stays off.
  }
}

export type Permission = NotificationPermission | "unsupported";

type NativeNotifications = {
  notify(title: string, body: string, onClick: () => void): Promise<void>;
};

/**
 * The desktop shell's notifications, or undefined in a browser. The desktop
 * app's webview denies the Web Notification API without asking, so the shell
 * shows them natively and the OS asks for permission on the first one.
 */
export function nativeNotifications(): NativeNotifications | undefined {
  const bridge = (globalThis as { phDesktop?: Partial<NativeNotifications> })
    .phDesktop;
  return typeof bridge?.notify === "function"
    ? (bridge as NativeNotifications)
    : undefined;
}

export const permission = (): Permission => {
  if (nativeNotifications()) return "granted";
  return typeof Notification === "undefined"
    ? "unsupported"
    : Notification.permission;
};

/** Asks the browser. Only a user gesture calls this. */
export async function askPermission(): Promise<Permission> {
  if (nativeNotifications()) return "granted";
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.requestPermission();
}

/** Shows one notification; `onClick` runs when the person clicks it. */
export function showNotification(
  title: string,
  options: { body?: string; tag?: string },
  onClick: () => void,
) {
  const native = nativeNotifications();
  if (native) {
    void native.notify(title, options.body ?? "", onClick).catch(() => {
      // Shown or not, the item is in the inbox.
    });
    return;
  }
  const n = new Notification(title, options);
  n.onclick = () => {
    window.focus();
    onClick();
    n.close();
  };
}

const shownAt = (workspaceId: string): number => {
  try {
    const all = JSON.parse(store()?.getItem(SHOWN_KEY) ?? "{}") as Record<
      string,
      string
    >;
    return all[workspaceId] ? Date.parse(all[workspaceId]) : 0;
  } catch {
    return 0;
  }
};

function markShown(workspaceId: string, createdAt: string) {
  try {
    const all = JSON.parse(store()?.getItem(SHOWN_KEY) ?? "{}") as Record<
      string,
      string
    >;
    all[workspaceId] = createdAt;
    store()?.setItem(SHOWN_KEY, JSON.stringify(all));
  } catch {
    // The next change may show the item again.
  }
}

/** Which of `items` this device should show now (11 "When"). */
export function toShow(
  workspaceId: string,
  items: readonly InboxItem[],
  enabled: readonly NotificationType[],
  now: Date,
): { show: InboxItem[]; newest: string | null } {
  const since = shownAt(workspaceId);
  const fresh = items.filter((item) => Date.parse(item.createdAt) > since);
  const newest = fresh.reduce<string | null>(
    (best, item) => (!best || item.createdAt > best ? item.createdAt : best),
    null,
  );
  const show = fresh.filter(
    (item) =>
      !item.readAt &&
      enabled.includes(item.type) &&
      now.getTime() - Date.parse(item.createdAt) <= RECENT_MS,
  );
  return { show, newest };
}

/** More than 3 items within 10 seconds become one notification. */
export const isBurst = (items: readonly InboxItem[]) => {
  if (items.length <= BURST.count) return false;
  const times = items.map((item) => Date.parse(item.createdAt));
  return Math.max(...times) - Math.min(...times) <= BURST.windowMs;
};

export function remember(workspaceId: string, newest: string | null) {
  if (newest) markShown(workspaceId, newest);
}

// One open tab shows each item: tabs announce themselves on a BroadcastChannel
// and the one with the lowest id among those heard lately is the leader.
const CHANNEL = "issueyard-inbox";
const HEARTBEAT_MS = 2000;
const tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const peers = new Map<string, number>();
let channel: BroadcastChannel | undefined;
let heartbeat: ReturnType<typeof setInterval> | undefined;

export function joinElection(): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  channel ??= new BroadcastChannel(CHANNEL);
  const own = channel;
  const announce = () => own.postMessage({ id: tabId });
  own.onmessage = (event: MessageEvent<{ id: string; bye?: boolean }>) => {
    const { id, bye } = event.data ?? {};
    if (!id) return;
    if (bye) peers.delete(id);
    else {
      // A tab that just opened learns of the others at once.
      if (!peers.has(id)) announce();
      peers.set(id, Date.now());
    }
  };
  announce();
  heartbeat = setInterval(announce, HEARTBEAT_MS);
  return () => {
    clearInterval(heartbeat);
    own.postMessage({ id: tabId, bye: true });
    own.close();
    channel = undefined;
    peers.clear();
  };
}

export function isLeader(now = Date.now()): boolean {
  if (!channel) return true;
  for (const [id, seen] of peers)
    if (now - seen > HEARTBEAT_MS * 3) peers.delete(id);
  return [...peers.keys()].every((id) => id >= tabId);
}
